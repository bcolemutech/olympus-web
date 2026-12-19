'use strict';

/**
 * Custom actions in play (planning/click-actions.md §4.3, §4.4, CK4; L-743 /
 * #942): the `custom` verb, `{ verb: 'custom', target, actionId }`, chosen
 * from the click menu with no INTERPRET call. The action is one an author
 * gave a character, a place (in town, or a settlement or point of interest)
 * or a battle map's feature (../loom-canon/custom-actions.js); ADJUDICATE
 * checks it and NARRATE is given its rule, which the player never sees.
 *
 *   locate(canonWorld, save, target)   what the target names, or null
 *   refusal(canonWorld, save, located, action)
 *                                      why it can't be done now, or null:
 *                                      not there, out of sight or reach, or
 *                                      what it `requires` isn't met
 *   priced(located, action)            what it costs on a battle map
 *   actionsOn(canonWorld, save, thing, { person })
 *                                      the actions a thing has: its own and,
 *                                      for a person, those their types give
 *                                      them (L-754)
 *   findAction(canonWorld, save, located, id)
 *                                      one of them by id, or null
 *   viewOf(canonWorld, save, thing, { person })
 *                                      the actions the click menu offers for
 *                                      a thing now (C9: those not possible
 *                                      for want of what they require are
 *                                      hidden)
 *
 * `target` is "feature:<id>" for a feature of the map the save stands on,
 * else the id of a character, a place in the save's town, or a location.
 *
 * Reach (§4.3): on a battle map, a feature needs the player in sight and
 * beside it, a character in sight and within TALK_RANGE squares, and a place
 * or a location needs the player on its own map. Off a battle map, a place
 * in town needs the player standing at it (or, in a town with ground, at its
 * door), a location needs them to be in it, and a character needs them to be
 * where the character is.
 *
 * Pure.
 */

const maps = require('../loom-canon/maps');
const town = require('../loom-canon/town');
const sight = require('../loom-canon/sight');
const mapDoors = require('../loom-canon/doors');
const custom = require('../loom-canon/custom-actions');
const npcTypes = require('../loom-canon/npc-types');
const people = require('./people');
const { doorStatesOf, carries } = require('./steps');
const { walksTown, atDoorOf } = require('./town-steps');

// How far from someone a custom action at them can be made, on a battle map,
// in squares (§4.3: as Talk is).
const TALK_RANGE = 6;

const live = (e) => Boolean(e) && !e.retired;
const chebyshev = (a, b) => Math.max(Math.abs(a.x - b.x), Math.abs(a.y - b.y));
const key = (c) => c.x + ',' + c.y;
// ./adjudicate.js needs this file's callers: required when used.
const adjudicate = () => require('./adjudicate');

/**
 * What a target names: `{ kind, id, thing, name, action? }` or null. A
 * feature must be on the map the save stands on; a place in town in the
 * town the save is in; anything else is looked up by id.
 */
function locate(canonWorld, save, target) {
  const id = typeof target === 'string' ? target : '';
  if (!id) return null;
  if (id.indexOf('feature:') === 0) {
    const { map } = maps.positionOf(canonWorld, save);
    const feature = map && (map.features || []).find((f) => f.id === id.slice(8));
    return feature ? { kind: 'feature', id: feature.id, thing: feature, name: feature.name } : null;
  }
  const person = (canonWorld.characters || {})[id];
  if (live(person)) return { kind: 'character', id, thing: person, name: person.name };
  const place = (canonWorld.places || {})[id];
  if (live(place) && place.locationId === save.location) {
    return { kind: 'place', id, thing: place, name: place.name };
  }
  const location = (canonWorld.locations || {})[id];
  if (live(location)) return { kind: 'location', id, thing: location, name: location.name };
  return null;
}

// What a battle map's reach and sight say of a located thing, or null.
function onMapRefusal(canonWorld, save, located, map, cell) {
  const { NOT_SEEN, NOBODY_SEEN, mapTarget } = adjudicate();
  if (located.kind === 'place' || located.kind === 'location') {
    const host = maps.hostOf(canonWorld, save);
    return host && host.id === located.id ? null : "You aren't at " + located.name + '.';
  }
  const target = located.kind === 'feature' ? 'feature:' + located.id : located.id;
  const there = mapTarget(canonWorld, save, map, target);
  if (!there) return located.name + " isn't here.";
  const inSight = sight.inSight(map, maps.viewerOf(canonWorld, save), doorStatesOf(save, map.id));
  if (!there.squares.some((s) => inSight[key(s)]))
    return located.kind === 'character' ? NOBODY_SEEN : NOT_SEEN;
  const far = Math.min(...there.squares.map((s) => chebyshev(s, cell)));
  if (located.kind === 'feature')
    return far > 1 ? 'You need to be beside ' + located.name + '.' : null;
  return far > TALK_RANGE
    ? 'You need to be closer to ' + located.name + ' (within ' + TALK_RANGE + ' squares).'
    : null;
}

// Where a character is, off a battle map: with no square of their own, at
// their place, or about town.
function personHere(canonWorld, save, person) {
  if (person.cell) return false;
  const here = town.positionOf(canonWorld, save);
  if (person.placeId) return Boolean(here.place) && here.place.id === person.placeId;
  return Boolean(person.locationId) && person.locationId === save.location;
}

// The reach rules off a battle map.
function offMapRefusal(canonWorld, save, located) {
  const at = 'You are not at ' + located.name + ': go there first.';
  if (located.kind === 'feature') return located.name + " isn't here.";
  if (located.kind === 'location') return save.location === located.id ? null : at;
  if (located.kind === 'place') {
    const here = town.positionOf(canonWorld, save);
    const standing = Boolean(here.place) && here.place.id === located.id;
    return standing || (walksTown(canonWorld, save) && atDoorOf(save, located.thing)) ? null : at;
  }
  return personHere(canonWorld, save, located.thing) ? null : located.name + " isn't here.";
}

/**
 * Whether an action's `requires` is met: null, or the line saying what is
 * wanted. An item is in the character's inventory; a door is in the state
 * named on its map (as this save has it).
 */
function requiresRefusal(canonWorld, save, action) {
  const needs = custom.requirementOf(action);
  if (!needs) return null;
  if (needs.item) return carries(save, needs.item) ? null : 'You need ' + needs.item + ' for that.';
  const map = (canonWorld.battleMaps || {})[needs.door.map];
  const door = map && mapDoors.doorOf(map, needs.door.id);
  const name = (door && door.name) || 'the door';
  const state = door && mapDoors.stateOf(door, doorStatesOf(save, needs.door.map));
  return state === needs.door.state
    ? null
    : 'That needs ' + name + ' to be ' + needs.door.state + '.';
}

/** Why a located thing can't be reached now, or null: sight and reach, or not being there. */
function reachRefusal(canonWorld, save, located) {
  const { map, cell } = maps.positionOf(canonWorld, save);
  return map
    ? onMapRefusal(canonWorld, save, located, map, cell)
    : offMapRefusal(canonWorld, save, located);
}

/** Why an action can't be done now at a located thing, or null. */
function refusal(canonWorld, save, located, action) {
  return reachRefusal(canonWorld, save, located) || requiresRefusal(canonWorld, save, action);
}

/** What using an action costs on a battle map (L-832): an object's price, or its own `ap`. */
function priced(located, action) {
  return {
    spend: 'object',
    what: 'using ' + located.name,
    own: action.ap,
    name: located.name,
  };
}

/**
 * The interactions someone's types give them in this save (L-754; RF1): from
 * their active types, less any set aside here, as custom actions in the Talk
 * group. None for someone hostile or down: they are not asked things.
 */
function interactionsOf(canonWorld, save, person) {
  if (!person || person.side === 'hostile') return [];
  const state = save && save.figures && save.figures[person.id];
  if (state && state.down) return [];
  return npcTypes.interactionActions(people.typesIn(canonWorld, save, person).active);
}

/**
 * The actions a thing has: its own, and for a person (`person`) the
 * interactions their types give, an action of their own with the same id
 * winning over one a type gives.
 */
function actionsOn(canonWorld, save, thing, { person = false } = {}) {
  const own = custom.actionsOf(thing);
  if (!person) return own;
  const ids = new Set(own.map((a) => a.id));
  return own.concat(interactionsOf(canonWorld, save, thing).filter((a) => !ids.has(a.id)));
}

/** One of a located thing's actions by id, or null. */
function findAction(canonWorld, save, located, id) {
  return (
    actionsOn(canonWorld, save, located.thing, { person: located.kind === 'character' }).find(
      (a) => a.id === id
    ) || null
  );
}

/**
 * The actions a thing's menu offers the save (C9): its valid ones, leaving
 * out any whose `requires` isn't met now, each `{ id, label, category, ap? }`
 * (`ap` its own price, for the page's cost). Reach is the page's to grey out
 * for something in sight; ADJUDICATE checks it again.
 */
function viewOf(canonWorld, save, thing, { person = false } = {}) {
  return actionsOn(canonWorld, save, thing, { person })
    .filter((a) => !requiresRefusal(canonWorld, save, a))
    .map((a) => ({ ...custom.forPlayer(a), ...(a.ap !== undefined ? { ap: a.ap } : {}) }));
}

module.exports = {
  TALK_RANGE,
  locate,
  reachRefusal,
  refusal,
  requiresRefusal,
  priced,
  interactionsOf,
  actionsOn,
  findAction,
  viewOf,
};

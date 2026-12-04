'use strict';

/**
 * Enter (planning/click-actions.md §4.3, CK2; L-742 / #941): onto a place's
 * map from where the save stands, chosen from the click menu, with no
 * INTERPRET call. A building in town is entered from its door (on a town
 * with ground) or from standing at it off its map (on one without); a place
 * on the world or a region map from standing at it, off its map. It is
 * checked as moving there is: reach (where you stand), a way in the save
 * knows (a place in town it has found; a world place it has discovered) and
 * locks (closed, retired, or needing what the character lacks). Once checked
 * it is a move to the place itself, adjudicated and narrated like any, which
 * lands on the place's map at its entry (../loom-canon/maps.js
 * arrivalMutations), as travelling there does.
 *
 *   enterCheck(canonWorld, save, placeId, found)
 *     → { refused }                     why not, as a line for the player
 *     | { place, actionText, proposedAction }
 *
 * `found` is the places the save has found in its town (./town-found.js
 * foundIn; null when it knows the town whole).
 *
 * Pure.
 */

const maps = require('../loom-canon/maps');
const town = require('../loom-canon/town');
const { isPlaceOpen, isPlayable } = require('../loom-canon/grading');
const { discoveredBy } = require('./discovery');
const { walksTown, atDoorOf } = require('./town-steps');
const { UNKNOWN } = require('./town-found');

const refused = (line) => ({ refused: line });
const nameOf = (place) => place.name || 'there';

// Already on the place's map, or on another one (whose exits come first).
function onMapRefusal(canonWorld, save, place) {
  if (!save.mapId) return null;
  const map = maps.mapOf(canonWorld, place);
  if (map && map.id === save.mapId) return "You're already in " + nameOf(place) + '.';
  return 'You are not at ' + nameOf(place) + ': leave this map first.';
}

// The locks on a way in: closed, retired, or needing what the character lacks.
function lockRefusal(canonWorld, save, place, open) {
  if (place.retired) return "That place can't be reached anymore.";
  if (!open) return 'The way into ' + nameOf(place) + ' is closed.';
  const required = town.missingAbility(place, save);
  if (required) return 'You lack what it takes to get in (requires: ' + required + ').';
  return null;
}

// A place in the town the save stands in.
function townPlaceCheck(canonWorld, save, place, found) {
  if (found && !found.has(place.id) && save.placeId !== place.id) return refused(UNKNOWN);
  const onMap = onMapRefusal(canonWorld, save, place);
  if (onMap) return refused(onMap);
  if (!maps.mapOf(canonWorld, place)) {
    return refused('There is no way into ' + nameOf(place) + ' to take.');
  }
  // Reach: at its door on the street, or standing at it off its map.
  const here = town.positionOf(canonWorld, save);
  const atIt = here.place
    ? here.place.id === place.id
    : walksTown(canonWorld, save) && atDoorOf(save, place);
  if (!atIt) {
    return refused(
      walksTown(canonWorld, save)
        ? 'You are not at the door of ' + nameOf(place) + ': go there first.'
        : 'You are not at ' + nameOf(place) + ': go there first.'
    );
  }
  const lock = lockRefusal(canonWorld, save, place, isPlaceOpen(canonWorld, place));
  return lock ? refused(lock) : null;
}

// A place on the world or a region map.
function worldPlaceCheck(canonWorld, save, place) {
  const known = place.id === save.location || discoveredBy(canonWorld, save).includes(place.id);
  if (!known) return refused(UNKNOWN);
  if (place.id !== save.location) {
    return refused('You are not at ' + nameOf(place) + ': travel there first.');
  }
  const onMap = onMapRefusal(canonWorld, save, place);
  if (onMap) return refused(onMap);
  const inTown = town.positionOf(canonWorld, save);
  if (inTown.place || inTown.point) return refused("You're already in " + nameOf(place) + '.');
  if (!maps.mapOf(canonWorld, place)) {
    return refused('There is no way into ' + nameOf(place) + ' to take.');
  }
  const lock = lockRefusal(canonWorld, save, place, isPlayable(canonWorld, place));
  return lock ? refused(lock) : null;
}

function enterCheck(canonWorld, save, placeId, found = null) {
  const id = typeof placeId === 'string' ? placeId : '';
  const inTown = (canonWorld.places || {})[id];
  const place =
    inTown && inTown.locationId === save.location ? inTown : canonWorld.locations[id] || null;
  if (!place) return refused(inTown ? 'That is not in this town.' : UNKNOWN);
  const no =
    place === inTown
      ? townPlaceCheck(canonWorld, save, place, found)
      : worldPlaceCheck(canonWorld, save, place);
  if (no) return no;
  return {
    place,
    actionText: 'go into ' + nameOf(place),
    proposedAction: { verb: 'move', targets: [place.id], params: { from: 'map', enter: true } },
  };
}

/** Whether a place can be entered now, for the map's click menu (C9: hidden when not). */
function canEnter(canonWorld, save, placeId, found = null) {
  return !enterCheck(canonWorld, save, placeId, found).refused;
}

module.exports = { enterCheck, canEnter };

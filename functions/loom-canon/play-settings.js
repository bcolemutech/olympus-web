'use strict';

/**
 * A world's own settings for how it is played (planning/click-actions.md
 * CK5; L-744 / #943): `world.play`, set over MCP by update_world (`play`).
 *
 *   suggestionTargets  whether hovering one of the GM's suggestions lights what it
 *                      is about on the map (default on). Off, the turn sends no
 *                      targets to light, for a world where they would give too much
 *                      away.
 *
 * Only what differs from the default is kept on the world: a setting set back to
 * its default is removed.
 *
 * Pure: no Firestore. Shared by the turn pipeline, the MCP tools and their tests.
 */

const FIELDS = ['suggestionTargets'];

/** Whether the world lights what a suggestion is about (L-744): on unless it says false. */
function suggestionTargetsOn(world) {
  return !world || !world.play || world.play.suggestionTargets !== false;
}

/** The settings as the world keeps them: `{ suggestionTargets: false }` or `{}`. */
function playOf(world) {
  return suggestionTargetsOn(world) ? {} : { suggestionTargets: false };
}

/**
 * The Firestore field changes for the settings given (`{ suggestionTargets? }`),
 * with `remove` standing for a field deleted: only what changes, so a setting
 * already as asked changes nothing.
 */
function playChanges(world, given, remove) {
  const fields = {};
  if (given.suggestionTargets === undefined) return fields;
  const on = suggestionTargetsOn(world);
  if (given.suggestionTargets === false && on) fields['play.suggestionTargets'] = false;
  else if (given.suggestionTargets === true && !on) fields['play.suggestionTargets'] = remove;
  return fields;
}

module.exports = { FIELDS, suggestionTargetsOn, playOf, playChanges };

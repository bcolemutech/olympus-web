'use strict';

/**
 * Custom actions on characters, places and features (planning/click-actions.md
 * §3.1 CK4, §4.4; L-743 / #942): what a world's author adds to a thing to be
 * done with it, "Pull the lever", "Bribe the guard", with a rule for the GM.
 * Objects have always carried their own (./objects.js, L-926); these are the
 * same idea for the other things a click can land on:
 *
 *   characters    `actions` on the character
 *   places        `actions` on a place in town, or on a settlement or point of
 *                 interest (a location)
 *   features      `actions` on a battle map's feature
 *
 * An action is `{ id, label, category?, rule, requires?, ap?, crime? }`:
 *
 *   id          lowercase letters, digits and dashes, unique on its thing
 *   label       what the menu says: "Pull the lever"
 *   category    where the menu groups it: interact (the default), talk,
 *               inspect or move; never fight (the combat module's own)
 *   rule        text for the GM saying what happens; the player never sees it
 *   requires    what the character needs: { item } one the character carries,
 *               a catalog item's id or a name (L-772), or
 *               { door: { map, id, state } } a door in a state
 *   ap          its own cost on a battle map, in place of the system's for
 *               using an object
 *   crime       the law it breaks (L-756; planning/npc-types.md §4.4):
 *               { law, kind? }, kind violence or other (the default), as
 *               INTERPRET marks a typed one, so a click can be a theft that
 *               the guards in sight challenge (../loom-turn/law.js)
 *
 *   TARGETS               the kinds of thing, as the tool names them
 *   normalise(list)       a list as stored, or the problems with it
 *   merge(list, patch)    `{ set, remove }` over a list, by id
 *   actionsOf(thing)      the valid actions a thing carries
 *   find(thing, id)       one by id, or null
 *   forPlayer(action)     what the page is sent: { id, label, category }
 *   requirementOf(action) { item } | { door } | null
 *
 * Pure.
 */

const TARGETS = Object.freeze(['character', 'place', 'location', 'feature']);
const CATEGORIES = Object.freeze(['interact', 'talk', 'inspect', 'move']);
const DEFAULT_CATEGORY = 'interact';
const DOOR_STATES = Object.freeze(['open', 'closed', 'locked']);

const MAX_ACTIONS = 12;
const MAX_LABEL = 40;
const MAX_RULE = 600;
const MAX_ITEM = 80;
const MAX_AP = 1000;
const MAX_CRIME_LAW = 160;
const CRIME_KINDS = Object.freeze(['violence', 'other']);

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const text = (v) => (typeof v === 'string' ? v.trim() : '');

/** The problems with `requires`, or none; and it as stored. */
function checkRequires(requires, where) {
  const problems = [];
  if (!isObject(requires)) {
    return { problems: [`${where}requires must be { item } or { door: { map, id, state } }.`] };
  }
  const keys = Object.keys(requires);
  const out = {};
  for (const key of keys) {
    if (key !== 'item' && key !== 'door') {
      problems.push(`${where}requires has no "${key}": it names an item or a door.`);
    }
  }
  if (requires.item !== undefined) {
    const item = text(requires.item);
    if (!item || item.length > MAX_ITEM) {
      problems.push(`${where}requires.item must be an item’s name of 1 to ${MAX_ITEM} characters.`);
    } else out.item = item;
  }
  if (requires.door !== undefined) {
    const door = requires.door;
    if (
      !isObject(door) ||
      typeof door.map !== 'string' ||
      !door.map ||
      typeof door.id !== 'string' ||
      !door.id ||
      !DOOR_STATES.includes(door.state)
    ) {
      problems.push(
        `${where}requires.door must be { map, id, state } with state ${DOOR_STATES.join(', ')}.`
      );
    } else out.door = { map: door.map, id: door.id, state: door.state };
  }
  if (!problems.length && out.item === undefined && out.door === undefined) {
    problems.push(`${where}requires must name an item or a door.`);
  }
  if (!problems.length && out.item !== undefined && out.door !== undefined) {
    problems.push(`${where}requires names an item or a door, not both: use two actions.`);
  }
  return problems.length ? { problems } : { requires: out };
}

/** The problems with `crime`, or none; and it as stored: `{ law, kind }`. */
function checkCrime(crime, where) {
  if (!isObject(crime)) return { problems: [`${where}crime must be { law, kind? }.`] };
  const problems = [];
  for (const key of Object.keys(crime)) {
    if (key !== 'law' && key !== 'kind') {
      problems.push(`${where}crime has no "${key}": it is { law, kind? }.`);
    }
  }
  const law = text(crime.law);
  if (!law || law.length > MAX_CRIME_LAW) {
    problems.push(`${where}crime.law must be 1 to ${MAX_CRIME_LAW} characters: the law it breaks.`);
  }
  if (crime.kind !== undefined && !CRIME_KINDS.includes(crime.kind)) {
    problems.push(`${where}crime.kind must be ${CRIME_KINDS.join(' or ')}.`);
  }
  return problems.length ? { problems } : { crime: { law, kind: crime.kind || 'other' } };
}

/**
 * One action as stored, from what a tool was given: `{ action }`, or
 * `{ problems }` naming each fault. Only the fields it has are kept.
 */
function normaliseOne(raw, where = '') {
  const problems = [];
  if (!isObject(raw)) return { problems: [`${where}must be { id, label, rule }.`] };
  const prefix = where ? `${where}: ` : '';
  const known = ['id', 'label', 'category', 'rule', 'requires', 'ap', 'crime'];
  for (const key of Object.keys(raw)) {
    if (!known.includes(key)) problems.push(`${prefix}"${key}" is not a field of an action.`);
  }
  const out = {};
  if (typeof raw.id !== 'string' || !ID.test(raw.id)) {
    problems.push(`${prefix}id must be lowercase letters, digits and dashes (40 at most).`);
  } else out.id = raw.id;
  const label = text(raw.label);
  if (!label || label.length > MAX_LABEL) {
    problems.push(`${prefix}label must be 1 to ${MAX_LABEL} characters: what the menu says.`);
  } else out.label = label;
  if (raw.category !== undefined) {
    if (!CATEGORIES.includes(raw.category)) {
      problems.push(
        `${prefix}category must be one of ${CATEGORIES.join(', ')}` +
          (raw.category === 'fight' ? ' (fighting is the combat module’s own)' : '') +
          '.'
      );
    } else if (raw.category !== DEFAULT_CATEGORY) out.category = raw.category;
  }
  const rule = text(raw.rule);
  if (!rule || rule.length > MAX_RULE) {
    problems.push(`${prefix}rule must be 1 to ${MAX_RULE} characters: what happens, for the GM.`);
  } else out.rule = rule;
  if (raw.ap !== undefined) {
    if (!Number.isInteger(raw.ap) || raw.ap < 0 || raw.ap > MAX_AP) {
      problems.push(`${prefix}ap must be a whole number from 0 to ${MAX_AP}.`);
    } else out.ap = raw.ap;
  }
  if (raw.requires !== undefined) {
    const checked = checkRequires(raw.requires, prefix);
    if (checked.problems) problems.push(...checked.problems);
    else out.requires = checked.requires;
  }
  if (raw.crime !== undefined) {
    const checked = checkCrime(raw.crime, prefix);
    if (checked.problems) problems.push(...checked.problems);
    else out.crime = checked.crime;
  }
  return problems.length ? { problems } : { action: out };
}

/** A whole list as stored, or `{ problems }`: at most MAX_ACTIONS, ids unique. */
function normalise(list) {
  if (!Array.isArray(list)) return { problems: ['actions must be a list.'] };
  const problems = [];
  const actions = [];
  const seen = new Set();
  list.forEach((raw, i) => {
    const done = normaliseOne(raw, `actions[${i}]` + (raw && raw.id ? ` "${raw.id}"` : ''));
    if (done.problems) return problems.push(...done.problems);
    if (seen.has(done.action.id)) {
      return problems.push(`actions[${i}]: the id "${done.action.id}" is used twice.`);
    }
    seen.add(done.action.id);
    actions.push(done.action);
  });
  if (actions.length > MAX_ACTIONS) {
    problems.push(`A thing carries at most ${MAX_ACTIONS} actions.`);
  }
  return problems.length ? { problems } : { actions };
}

/**
 * `{ set, remove }` over a stored list, by id: `set` adds an action or
 * replaces the one with its id (as a whole: it is given complete), `remove`
 * takes them away. { actions, added, changed, removed } or { problems }.
 */
function merge(list, { set = [], remove = [] } = {}) {
  const problems = [];
  const by = new Map((Array.isArray(list) ? list : []).map((a) => [a.id, a]));
  const added = [];
  const changed = [];
  const removed = [];
  for (const id of remove) {
    if (by.delete(id)) removed.push(id);
    else problems.push(`There is no action "${id}" to remove.`);
  }
  const given = normalise(set);
  if (given.problems) problems.push(...given.problems);
  else {
    for (const action of given.actions) {
      (by.has(action.id) ? changed : added).push(action.id);
      by.set(action.id, action);
    }
  }
  if (problems.length) return { problems };
  const actions = [...by.values()];
  if (actions.length > MAX_ACTIONS) {
    return { problems: [`A thing carries at most ${MAX_ACTIONS} actions.`] };
  }
  return { actions, added, changed, removed };
}

/** The valid actions a thing (a character, place, location or feature) carries. */
function actionsOf(thing) {
  const list = thing && Array.isArray(thing.actions) ? thing.actions : [];
  return list.filter((a) => isObject(a) && ID.test(a.id || '') && text(a.label) && text(a.rule));
}

/** One of a thing's actions by id, or null. */
function find(thing, id) {
  return actionsOf(thing).find((a) => a.id === id) || null;
}

/** What the page is sent of an action: never its rule, what it requires or its crime. */
function forPlayer(action) {
  return {
    id: action.id,
    label: action.label,
    category: action.category || DEFAULT_CATEGORY,
  };
}

/** What an action requires: { item } or { door: { map, id, state } }, or null. */
function requirementOf(action) {
  const r = action && action.requires;
  if (!isObject(r)) return null;
  if (typeof r.item === 'string' && r.item) return { item: r.item };
  if (isObject(r.door) && r.door.map && r.door.id && DOOR_STATES.includes(r.door.state)) {
    return { door: r.door };
  }
  return null;
}

module.exports = {
  TARGETS,
  CATEGORIES,
  DEFAULT_CATEGORY,
  DOOR_STATES,
  MAX_ACTIONS,
  MAX_LABEL,
  MAX_RULE,
  MAX_AP,
  MAX_CRIME_LAW,
  CRIME_KINDS,
  normalise,
  normaliseOne,
  merge,
  actionsOf,
  find,
  forPlayer,
  requirementOf,
};

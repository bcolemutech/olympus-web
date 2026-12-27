'use strict';

/**
 * The items module's settings (planning/inventory.md §4.2, RI15; L-771 /
 * #1105): a system's `modules.items`, checked when the system is saved.
 *
 *   slots   [{ id, name, hand?, count? }]  where things are worn or wielded:
 *           `hand` a hand, holding a weapon, a shield or a torch; `count` how
 *           many such things fit (two rings). The ten below by default; a
 *           genre with no cloaks or belts lists its own.
 *
 * `false` leaves the module off: things are carried and described, but give
 * no numbers and are worn nowhere. A system that says nothing has it on,
 * with the default slots.
 *
 *   isOff(system)     whether it is off
 *   slotsOf(system)   its slots, each with `hand` and `count`; none when off
 *   check             the settings, for ../../loom-canon/systems.js
 *
 * Pure.
 */

const SLOTS = Object.freeze(
  [
    { id: 'main-hand', name: 'Main hand', hand: true },
    { id: 'off-hand', name: 'Off hand', hand: true },
    { id: 'body', name: 'Body' },
    { id: 'head', name: 'Head' },
    { id: 'feet', name: 'Feet' },
    { id: 'cloak', name: 'Cloak' },
    { id: 'neck', name: 'Neck' },
    { id: 'ring', name: 'Ring', count: 2 },
    { id: 'belt', name: 'Belt' },
  ].map((slot) => Object.freeze(slot))
);
const KEYS = ['slots'];
const SLOT_KEYS = ['id', 'name', 'hand', 'count'];
const ID = /^[a-z][a-z0-9-]{0,39}$/;
// Where something not worn is: never a slot's name (a save's `where`, L-772).
const RESERVED = ['pack'];
const MAX_SLOTS = 20;
const MAX_NAME = 40;
const MAX_COUNT = 10;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const settingsOf = (system) => system && system.modules && system.modules.items;

/** Whether the system leaves the module off. */
function isOff(system) {
  return settingsOf(system) === false;
}

/** The system's slots, each `{ id, name, hand, count }`; none when the module is off. */
function slotsOf(system) {
  if (isOff(system)) return [];
  const own = settingsOf(system);
  const list = isObject(own) && Array.isArray(own.slots) ? own.slots : SLOTS;
  return list.map((s) => ({ id: s.id, name: s.name, hand: s.hand === true, count: s.count || 1 }));
}

/** What's wrong with a system's `modules.items`, each named into `errors`. */
function check(settings, { errors, at = 'modules.items' }) {
  if (settings === false) return;
  if (!isObject(settings)) {
    errors.push(
      `${at} must be the items module's settings ({ slots? }), or false to leave it off.`
    );
    return;
  }
  for (const key of Object.keys(settings)) {
    if (!KEYS.includes(key)) errors.push(`${at}: "${key}" isn't an items setting (slots).`);
  }
  const { slots } = settings;
  if (slots === undefined) return;
  if (!Array.isArray(slots) || !slots.length || slots.length > MAX_SLOTS) {
    errors.push(`${at}.slots must be a list of 1 to ${MAX_SLOTS} { id, name, hand?, count? }.`);
    return;
  }
  const ids = new Set();
  slots.forEach((slot, i) => {
    const where = `${at}.slots[${i}]`;
    if (!isObject(slot)) {
      errors.push(`${where} must be { id, name, hand?, count? }.`);
      return;
    }
    const extra = Object.keys(slot).filter((k) => !SLOT_KEYS.includes(k));
    if (extra.length) errors.push(`${where}: "${extra[0]}" isn't part of a slot.`);
    if (typeof slot.id !== 'string' || !ID.test(slot.id)) {
      errors.push(`${where}.id must be lowercase letters, digits and dashes ("main-hand").`);
    } else if (RESERVED.includes(slot.id)) {
      errors.push(`${where}.id can't be "${slot.id}": that is where things not worn are.`);
    } else if (ids.has(slot.id)) errors.push(`${where}.id "${slot.id}" is used twice.`);
    else ids.add(slot.id);
    if (typeof slot.name !== 'string' || !slot.name.trim() || slot.name.length > MAX_NAME) {
      errors.push(`${where}.name is required (at most ${MAX_NAME} characters).`);
    }
    if (slot.hand !== undefined && typeof slot.hand !== 'boolean') {
      errors.push(`${where}.hand must be true or false.`);
    }
    if (
      slot.count !== undefined &&
      !(Number.isInteger(slot.count) && slot.count >= 1 && slot.count <= MAX_COUNT)
    ) {
      errors.push(`${where}.count must be a whole number from 1 to ${MAX_COUNT}.`);
    }
  });
}

module.exports = { SLOTS, isOff, slotsOf, check };
